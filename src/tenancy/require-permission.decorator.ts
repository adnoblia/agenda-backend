import { Can } from '@nestjs/authorization';
import type { ExecutionContext } from '@nestjs/common';
import { TenantPolicy } from './tenant.policy.js';
import type { Permission } from '../roles/permissions.js';

/** The `:tenantId` of the route, read before pipes run. */
export function tenantIdOf(context: ExecutionContext): string {
  const params = context.switchToHttp().getRequest<{ params: { tenantId?: string } }>().params;
  return params.tenantId ?? '';
}

/**
 * Requires an active membership in the route's tenant whose role holds
 * `permission`. Use on a controller or a handler; denied callers get 403.
 */
export function RequirePermission(permission: Permission) {
  return Can(TenantPolicy, 'can', (context) => [tenantIdOf(context), permission] as const);
}

/** Requires any active membership in the route's tenant. */
export function RequireMembership() {
  return Can(TenantPolicy, 'isMember', (context) => [tenantIdOf(context)] as const);
}
