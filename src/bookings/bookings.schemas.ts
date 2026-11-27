import { z } from 'zod';

const email = z.email().max(254).transform((value) => value.trim().toLowerCase());
const phone = z.string().trim().min(3).max(40).regex(/^[+0-9 ()-]+$/, 'Digits, spaces, + ( ) - only');

export const customerDetailsSchema = z.strictObject({
  name: z.string().trim().min(1).max(120),
  email: email.optional(),
  phone: phone.optional(),
});
export type CustomerDetails = z.infer<typeof customerDetailsSchema>;

const startsAt = z.iso.datetime({ offset: true });
const notes = z.string().trim().max(1000).optional();

/** Anonymous booking: the client gives their details and gets a manage token back. */
export const publicBookingSchema = z.strictObject({
  serviceId: z.uuid(),
  resourceId: z.uuid(),
  startsAt,
  customer: customerDetailsSchema,
  notes,
});
export type PublicBooking = z.infer<typeof publicBookingSchema>;

/** Booking entered by staff: a walk-in or a phone call. */
export const staffBookingSchema = z
  .strictObject({
    serviceId: z.uuid(),
    resourceId: z.uuid(),
    startsAt,
    customerId: z.uuid().optional(),
    customer: customerDetailsSchema.optional(),
    status: z.enum(['confirmed', 'pending']).default('confirmed'),
    notes,
  })
  .refine((v) => (v.customerId === undefined) !== (v.customer === undefined), {
    message: 'Give either customerId or customer',
    path: ['customerId'],
  });
export type StaffBooking = z.infer<typeof staffBookingSchema>;

export const rescheduleSchema = z.strictObject({ startsAt });
export type Reschedule = z.infer<typeof rescheduleSchema>;

export const cancelSchema = z.strictObject({
  reason: z.string().trim().max(300).optional(),
});
export type Cancel = z.infer<typeof cancelSchema>;

export const listBookingsQuerySchema = z
  .strictObject({
    /** Instants (with offset). The window is half-open: [from, to). */
    from: startsAt,
    to: startsAt,
    resourceId: z.uuid().optional(),
  })
  .refine((q) => Date.parse(q.from) < Date.parse(q.to), { message: 'from must be before to', path: ['to'] })
  .refine((q) => Date.parse(q.to) - Date.parse(q.from) <= 31 * 86_400_000, {
    message: 'The window can be at most 31 days',
    path: ['to'],
  });
export type ListBookingsQuery = z.infer<typeof listBookingsQuerySchema>;
