import { Can } from '@nestjs/authorization';
import type { ExecutionContext } from '@nestjs/common';
import { TenantPolicy } from './tenant.policy.js';
import type { Permission } from '../roles/permissions.js';

/** El `:tenantId` de la ruta, leído antes de que se ejecuten los pipes. */
export function tenantIdOf(context: ExecutionContext): string {
  const params = context.switchToHttp().getRequest<{ params: { tenantId?: string } }>().params;
  return params.tenantId ?? '';
}

/**
 * Exige una membresía activa en el inquilino de la ruta cuyo rol tenga
 * `permission`. Se usa en un controlador o en un handler; quien no tenga acceso recibe 403.
 */
export function RequirePermission(permission: Permission) {
  return Can(TenantPolicy, 'can', (context) => [tenantIdOf(context), permission] as const);
}

/** Exige cualquier membresía activa en el inquilino de la ruta. */
export function RequireMembership() {
  return Can(TenantPolicy, 'isMember', (context) => [tenantIdOf(context)] as const);
}
