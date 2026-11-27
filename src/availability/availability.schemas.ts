import { z } from 'zod';

const MAX_RANGE_DAYS = 31;

export const availabilityQuerySchema = z
  .strictObject({
    serviceId: z.uuid(),
    /** First local calendar day of the search, inclusive (YYYY-MM-DD, in the business's zone). */
    from: z.iso.date(),
    /** Last local calendar day, inclusive. */
    to: z.iso.date(),
    resourceId: z.uuid().optional(),
    /** Only resources working in this location. */
    locationId: z.uuid().optional(),
  })
  .refine((q) => q.from <= q.to, { message: 'from must not be after to', path: ['to'] })
  .refine(
    (q) => (Date.parse(q.to) - Date.parse(q.from)) / 86_400_000 < MAX_RANGE_DAYS,
    { message: `The range can be at most ${MAX_RANGE_DAYS} days`, path: ['to'] },
  );
export type AvailabilityQuery = z.infer<typeof availabilityQuerySchema>;
