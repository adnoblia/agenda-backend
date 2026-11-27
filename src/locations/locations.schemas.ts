import { z } from 'zod';
import { isValidTimezone } from '../common/validators/timezone.js';

const timezone = z.string().max(64).refine(isValidTimezone, 'Unknown IANA time zone');

export const createLocationSchema = z.strictObject({
  name: z.string().trim().min(1).max(120),
  timezone,
});
export type CreateLocation = z.infer<typeof createLocationSchema>;

export const updateLocationSchema = z.strictObject({
  name: z.string().trim().min(1).max(120).optional(),
  timezone: timezone.optional(),
  active: z.boolean().optional(),
});
export type UpdateLocation = z.infer<typeof updateLocationSchema>;
