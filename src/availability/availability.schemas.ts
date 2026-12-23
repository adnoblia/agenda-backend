import { z } from 'zod';

const MAX_RANGE_DAYS = 31;

export const availabilityQuerySchema = z
  .strictObject({
    serviceId: z.uuid(),
    /** Primer día local del calendario de la búsqueda, inclusive (AAAA-MM-DD, en la zona del negocio). */
    from: z.iso.date(),
    /** Último día local del calendario, inclusive. */
    to: z.iso.date(),
    resourceId: z.uuid().optional(),
    /** Solo recursos que trabajan en esta sede. */
    locationId: z.uuid().optional(),
  })
  .refine((q) => q.from <= q.to, { message: 'from must not be after to', path: ['to'] })
  .refine(
    (q) => (Date.parse(q.to) - Date.parse(q.from)) / 86_400_000 < MAX_RANGE_DAYS,
    { message: `The range can be at most ${MAX_RANGE_DAYS} days`, path: ['to'] },
  );
export type AvailabilityQuery = z.infer<typeof availabilityQuerySchema>;
