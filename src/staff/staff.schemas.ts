import { z } from 'zod';

export const inviteStaffSchema = z.strictObject({
  email: z.email().max(254).transform((value) => value.trim().toLowerCase()),
  roleId: z.uuid(),
  jobTitle: z.string().trim().min(1).max(120).optional(),
  locationId: z.uuid().nullable().optional(),
});
export type InviteStaff = z.infer<typeof inviteStaffSchema>;

export const updateStaffSchema = z.strictObject({
  roleId: z.uuid().optional(),
  jobTitle: z.string().trim().min(1).max(120).nullable().optional(),
  status: z.enum(['active', 'disabled']).optional(),
  locationId: z.uuid().nullable().optional(),
});
export type UpdateStaff = z.infer<typeof updateStaffSchema>;
