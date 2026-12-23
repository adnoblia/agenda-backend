import { z } from 'zod';

const money = z.number().int().min(0).max(100_000_000_00);
const buffer = z.number().int().min(0).max(240);
const category = z.string().trim().min(1).max(60);

export const createServiceSchema = z.strictObject({
  name: z.string().trim().min(1).max(120),
  durationMinutes: z.number().int().min(5).max(1440),
  category: category.nullable().optional(),
  priceCents: money.default(0),
  currency: z.string().regex(/^[A-Z]{3}$/, 'ISO 4217 code, e.g. ARS').default('ARS'),
  bufferBeforeMinutes: buffer.default(0),
  bufferAfterMinutes: buffer.default(0),
  active: z.boolean().default(true),
  requiresPayment: z.boolean().default(false),
});
export type CreateService = z.infer<typeof createServiceSchema>;

export const updateServiceSchema = z.strictObject({
  name: z.string().trim().min(1).max(120).optional(),
  durationMinutes: z.number().int().min(5).max(1440).optional(),
  category: category.nullable().optional(),
  priceCents: money.optional(),
  currency: z.string().regex(/^[A-Z]{3}$/).optional(),
  bufferBeforeMinutes: buffer.optional(),
  bufferAfterMinutes: buffer.optional(),
  active: z.boolean().optional(),
  requiresPayment: z.boolean().optional(),
});
export type UpdateService = z.infer<typeof updateServiceSchema>;
