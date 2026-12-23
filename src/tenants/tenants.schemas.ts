import { z } from 'zod';
import { isValidTimezone } from '../common/validators/timezone.js';
import { normalizarTelefonoWhatsApp } from '../common/validators/phone.js';

const timezone = z
  .string()
  .max(64)
  .refine(isValidTimezone, 'Unknown IANA time zone, e.g. America/Argentina/Buenos_Aires');

export const createTenantSchema = z.strictObject({
  name: z.string().trim().min(1).max(120),
  /** Identificador de la URL pública: letras minúsculas, dígitos y guiones, de 3 a 40 caracteres. */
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

const paymentText = z.string().trim().min(1).max(120).nullable().optional();

/** WhatsApp del negocio: vacío equivale a no tenerlo; si no, debe ser un número internacional. */
const whatsappPhone = z
  .string()
  .trim()
  .max(30)
  .transform((value, ctx) => {
    if (value === '') return null;
    const normalizado = normalizarTelefonoWhatsApp(value);
    if (normalizado) return normalizado;
    ctx.addIssue({
      code: 'custom',
      message: 'Dame un número de WhatsApp con código de país, p.ej. +54 11 5555-0100',
    });
    return z.NEVER;
  })
  .nullable()
  .optional();

export const updateSettingsSchema = z.strictObject({
  requireCustomerPhone: z.boolean().optional(),
  paymentHolder: paymentText,
  paymentAccount: paymentText,
  paymentAlias: paymentText,
  whatsappPhone,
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

/** La baja es definitiva para la aplicación: el negocio debe escribir su propia URL para confirmar. */
export const deleteTenantSchema = z.strictObject({
  confirmSlug: z.string().min(1).max(40),
});
export type DeleteTenant = z.infer<typeof deleteTenantSchema>;
