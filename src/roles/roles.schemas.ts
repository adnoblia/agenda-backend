import { z } from 'zod';
import { PERMISSIONS } from './permissions.js';

const permission = z.enum(PERMISSIONS);

export const createRoleSchema = z.strictObject({
  name: z.string().trim().min(1).max(60),
  permissions: z.array(permission).max(PERMISSIONS.length).default([]),
});
export type CreateRole = z.infer<typeof createRoleSchema>;

export const updateRoleSchema = z.strictObject({
  name: z.string().trim().min(1).max(60).optional(),
  permissions: z.array(permission).max(PERMISSIONS.length).optional(),
});
export type UpdateRole = z.infer<typeof updateRoleSchema>;
