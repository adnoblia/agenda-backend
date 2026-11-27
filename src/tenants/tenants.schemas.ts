import { z } from 'zod';
import { isValidTimezone } from '../common/validators/timezone.js';

const timezone = z
  .string()
  .max(64)
  .refine(isValidTimezone, 'Unknown IANA time zone, e.g. America/Argentina/Buenos_Aires');

export const createTenantSchema = z.strictObject({
  name: z.string().trim().min(1).max(120),
  /** Public URL identifier: lowercase letters, digits and dashes, 3 to 40 chars. */
  slug: z
    .string()
    .regex(/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/, 'Lowercase letters, digits and dashes only'),
  timezone,
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/, 'ISO 4217 code, e.g. ARS')
    .default('ARS'),
  locale: z.string().regex(/^[a-z]{2}(-[A-Z]{2})?$/).default('es-AR'),
});
export type CreateTenant = z.infer<typeof createTenantSchema>;

export const updateTenantSchema = z.strictObject({
  name: z.string().trim().min(1).max(120).optional(),
  timezone: timezone.optional(),
});
export type UpdateTenant = z.infer<typeof updateTenantSchema>;

const minutes = (max: number) => z.number().int().min(0).max(max);

export const updateSettingsSchema = z.strictObject({
  minLeadMinutes: minutes(43_200).optional(),
  maxAdvanceDays: z.number().int().min(1).max(365).optional(),
  cancelFreeUntilHours: z.number().int().min(0).max(8_760).optional(),
  rescheduleFreeUntilHours: z.number().int().min(0).max(8_760).optional(),
  maxActiveBookingsPerCustomer: z.number().int().min(1).max(100).optional(),
  autoConfirm: z.boolean().optional(),
  holdMinutes: z.number().int().min(1).max(60).optional(),
  slotGranularityMinutes: z.union([
    z.literal(5),
    z.literal(10),
    z.literal(15),
    z.literal(20),
    z.literal(30),
    z.literal(60),
  ]).optional(),
});
export type UpdateSettings = z.infer<typeof updateSettingsSchema>;

export const suspendTenantSchema = z.strictObject({
  reason: z.string().trim().max(300).optional(),
});
export type SuspendTenant = z.infer<typeof suspendTenantSchema>;

/** Deleting is final for the application: the business must type its own URL to confirm. */
export const deleteTenantSchema = z.strictObject({
  confirmSlug: z.string().min(1).max(40),
});
export type DeleteTenant = z.infer<typeof deleteTenantSchema>;
