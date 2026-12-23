import { z } from 'zod';
import { isValidTimezone } from '../common/validators/timezone.js';

const timezone = z.string().max(64).refine(isValidTimezone, 'Unknown IANA time zone');
const color = z.string().regex(/^#[0-9A-Fa-f]{6}$/, 'Hex color, e.g. #1E88E5');

export const createResourceSchema = z
  .strictObject({
    type: z.enum(['staff', 'room', 'court', 'equipment']),
    name: z.string().trim().min(1).max(120),
    locationId: z.uuid().optional(),
    /** Obligatorio para el personal: la persona a quien pertenece la agenda de este recurso. */
    membershipId: z.uuid().optional(),
    acceptsBookings: z.boolean().default(true),
    timezone: timezone.optional(),
    color: color.optional(),
  })
  .refine((value) => value.type !== 'staff' || value.membershipId !== undefined, {
    message: 'A staff resource needs the membershipId of its person',
    path: ['membershipId'],
  });
export type CreateResource = z.infer<typeof createResourceSchema>;

export const updateResourceSchema = z.strictObject({
  name: z.string().trim().min(1).max(120).optional(),
  locationId: z.uuid().nullable().optional(),
  acceptsBookings: z.boolean().optional(),
  active: z.boolean().optional(),
  timezone: timezone.nullable().optional(),
  color: color.nullable().optional(),
});
export type UpdateResource = z.infer<typeof updateResourceSchema>;

export const setResourceServicesSchema = z.strictObject({
  services: z
    .array(
      z.strictObject({
        serviceId: z.uuid(),
        durationOverrideMinutes: z.number().int().min(5).max(1440).nullable().optional(),
        priceOverrideCents: z.number().int().min(0).nullable().optional(),
      }),
    )
    .max(200)
    .refine((items) => new Set(items.map((i) => i.serviceId)).size === items.length, {
      message: 'A service can be listed only once',
    }),
});
export type SetResourceServices = z.infer<typeof setResourceServicesSchema>;
