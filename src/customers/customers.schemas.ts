import { z } from 'zod';

const email = z.email().max(254).transform((value) => value.trim().toLowerCase());
const phone = z.string().trim().min(3).max(40).regex(/^[+0-9 ()-]+$/, 'Digits, spaces, + ( ) - only');

export const createCustomerSchema = z.strictObject({
  name: z.string().trim().min(1).max(120),
  email: email.optional(),
  phone: phone.optional(),
  notes: z.string().trim().max(2000).optional(),
});
export type CreateCustomer = z.infer<typeof createCustomerSchema>;

export const updateCustomerSchema = z.strictObject({
  name: z.string().trim().min(1).max(120).optional(),
  email: email.nullable().optional(),
  phone: phone.nullable().optional(),
  notes: z.string().trim().max(2000).nullable().optional(),
});
export type UpdateCustomer = z.infer<typeof updateCustomerSchema>;

export const listCustomersQuerySchema = z.strictObject({
  q: z.string().trim().min(1).max(120).optional(),
});
export type ListCustomersQuery = z.infer<typeof listCustomersQuerySchema>;
