import { Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DatabaseContext } from '../database/database-context.js';
import { DomainError } from '../common/errors/domain.error.js';
import { isPgError, PG_FOREIGN_KEY_VIOLATION, PG_UNIQUE_VIOLATION } from '../database/pg-errors.js';
import { AuditService } from '../audit/audit.service.js';
import { Role } from './role.entity.js';
import { RoleService } from './role-service.entity.js';
import { OWNER_SYSTEM_KEY, ROLE_ASSIGNABLE_PERMISSIONS, type Permission } from './permissions.js';
import type { CreateRole, UpdateRole } from './roles.schemas.js';
import { syncRole } from './role-services.sync.js';
import { BookableService } from '../services/bookable-service.entity.js';
import { In, type EntityManager } from 'typeorm';

export interface RoleView {
  id: string;
  name: string;
  permissions: Permission[];
  /** Servicios que hace quien tiene este puesto. */
  serviceIds: string[];
  system: boolean;
}

function toRoleView(role: Role, serviceIds: string[]): RoleView {
  return {
    id: role.id,
    name: role.name,
    permissions: role.permissions,
    serviceIds,
    system: role.systemKey !== null,
  };
}

/**
 * Los servicios de un puesto deben ser del mismo negocio. La clave foránea no lo impide
 * (el servicio de otro negocio existe), y la RLS solo mira la fila del puesto.
 */
async function assertServicesOfTenant(manager: EntityManager, tenantId: string, serviceIds: string[]): Promise<void> {
  const unique = [...new Set(serviceIds)];
  if (unique.length === 0) return;
  const found = await manager.count(BookableService, { where: { tenantId, id: In(unique) } });
  if (found !== unique.length) {
    throw new DomainError('SERVICE_NOT_FOUND', 'One of the services does not exist', 422);
  }
}

/** Un puesto solo puede dar permisos de su propia agenda; el resto es exclusivo del propietario. */
export function assertAssignable(permissions: readonly Permission[]): void {
  const rejected = permissions.filter((p) => !ROLE_ASSIGNABLE_PERMISSIONS.includes(p));
  if (rejected.length > 0) {
    throw new DomainError(
      'PERMISSION_NOT_ASSIGNABLE',
      `This role cannot be given: ${rejected.join(', ')}`,
      422,
    );
  }
}

@Injectable()
export class RolesService {
  constructor(
    private readonly db: DatabaseContext,
    private readonly audit: AuditService,
  ) {}

  list(tenantId: string): Promise<RoleView[]> {
    return this.db.withTenant(tenantId, async (manager) => {
      const roles = await manager.find(Role, {
        where: { tenantId },
        order: { name: 'ASC' },
      });
      const links = await manager.find(RoleService, { where: { tenantId } });
      return roles.map((role) =>
        toRoleView(
          role,
          links.filter((l) => l.roleId === role.id).map((l) => l.serviceId),
        ),
      );
    });
  }

  async create(tenantId: string, actorId: string, input: CreateRole): Promise<RoleView> {
    assertAssignable(input.permissions);
    const id = randomUUID();
    const serviceIds = [...new Set(input.serviceIds)];
    try {
      await this.db.withTenant(
        tenantId,
        async (manager) => {
          await assertServicesOfTenant(manager, tenantId, serviceIds);
          await manager.insert(Role, {
            id,
            tenantId,
            name: input.name,
            permissions: input.permissions,
            systemKey: null,
          });
          if (serviceIds.length > 0) {
            await manager.insert(
              RoleService,
              serviceIds.map((serviceId) => ({ roleId: id, serviceId, tenantId })),
            );
          }
          await this.audit.record(manager, {
            tenantId,
            actorUserId: actorId,
            entity: 'role',
            entityId: id,
            action: 'create',
            diff: { ...input },
          });
        },
        actorId,
      );
    } catch (error) {
      if (isPgError(error, PG_UNIQUE_VIOLATION)) {
        throw new DomainError('ROLE_NAME_TAKEN', 'A role with this name already exists', 409);
      }
      if (isPgError(error, PG_FOREIGN_KEY_VIOLATION)) {
        throw new DomainError('SERVICE_NOT_FOUND', 'One of the services does not exist', 422);
      }
      throw error;
    }
    return this.get(tenantId, id);
  }

  async update(
    tenantId: string,
    actorId: string,
    roleId: string,
    input: UpdateRole,
  ): Promise<RoleView> {
    if (input.permissions) assertAssignable(input.permissions);
    const role = await this.load(tenantId, roleId);
    if (role.systemKey === OWNER_SYSTEM_KEY) {
      throw new DomainError('OWNER_ROLE_LOCKED', 'The owner role cannot be changed', 422);
    }
    const { serviceIds, ...columns } = input;
    const before = await this.get(tenantId, roleId);
    try {
      await this.db.withTenant(
        tenantId,
        async (manager) => {
          if (Object.keys(columns).length > 0) {
            await manager.update(Role, { id: roleId, tenantId }, columns);
          }
          if (serviceIds) {
            await assertServicesOfTenant(manager, tenantId, serviceIds);
            await manager.delete(RoleService, { roleId, tenantId });
            const unique = [...new Set(serviceIds)];
            if (unique.length > 0) {
              await manager.insert(
                RoleService,
                unique.map((serviceId) => ({ roleId, serviceId, tenantId })),
              );
            }
            await syncRole(manager, tenantId, roleId);
          }
          await this.audit.record(manager, {
            tenantId,
            actorUserId: actorId,
            entity: 'role',
            entityId: roleId,
            action: 'update',
            diff: {
              before: { name: before.name, permissions: before.permissions, serviceIds: before.serviceIds },
              after: { ...input },
            },
          });
        },
        actorId,
      );
    } catch (error) {
      if (isPgError(error, PG_UNIQUE_VIOLATION)) {
        throw new DomainError('ROLE_NAME_TAKEN', 'A role with this name already exists', 409);
      }
      if (isPgError(error, PG_FOREIGN_KEY_VIOLATION)) {
        throw new DomainError('SERVICE_NOT_FOUND', 'One of the services does not exist', 422);
      }
      throw error;
    }
    return this.get(tenantId, roleId);
  }

  async remove(tenantId: string, actorId: string, roleId: string): Promise<void> {
    const role = await this.load(tenantId, roleId);
    if (role.systemKey !== null) {
      throw new DomainError('SYSTEM_ROLE_PROTECTED', 'Seeded roles cannot be deleted', 422);
    }
    try {
      await this.db.withTenant(
        tenantId,
        async (manager) => {
          await manager.delete(Role, { id: roleId, tenantId });
          await this.audit.record(manager, {
            tenantId,
            actorUserId: actorId,
            entity: 'role',
            entityId: roleId,
            action: 'delete',
            diff: { name: role.name, permissions: role.permissions },
          });
        },
        actorId,
      );
    } catch (error) {
      // las membresías referencian a los roles con ON DELETE RESTRICT
      if (isPgError(error, PG_FOREIGN_KEY_VIOLATION)) {
        throw new DomainError('ROLE_IN_USE', 'Reassign the people with this role before deleting it', 409);
      }
      throw error;
    }
  }

  private async get(tenantId: string, roleId: string): Promise<RoleView> {
    const role = await this.load(tenantId, roleId);
    const links = await this.db.withTenant(tenantId, (manager) =>
      manager.find(RoleService, { where: { roleId, tenantId } }),
    );
    return toRoleView(role, links.map((l) => l.serviceId));
  }

  private async load(tenantId: string, roleId: string): Promise<Role> {
    const role = await this.db.withTenant(tenantId, (manager) =>
      manager.findOne(Role, { where: { id: roleId, tenantId } }),
    );
    if (!role) throw new NotFoundException('Role not found');
    return role;
  }
}
