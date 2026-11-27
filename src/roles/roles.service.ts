import { Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DatabaseContext } from '../database/database-context.js';
import { DomainError } from '../common/errors/domain.error.js';
import { isPgError, PG_FOREIGN_KEY_VIOLATION, PG_UNIQUE_VIOLATION } from '../database/pg-errors.js';
import { AuditService } from '../audit/audit.service.js';
import { Role } from './role.entity.js';
import { OWNER_SYSTEM_KEY, type Permission } from './permissions.js';
import type { CreateRole, UpdateRole } from './roles.schemas.js';

export interface RoleView {
  id: string;
  name: string;
  permissions: Permission[];
  system: boolean;
}

function toRoleView(role: Role): RoleView {
  return {
    id: role.id,
    name: role.name,
    permissions: role.permissions,
    system: role.systemKey !== null,
  };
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
      return roles.map(toRoleView);
    });
  }

  async create(tenantId: string, actorId: string, input: CreateRole): Promise<RoleView> {
    const id = randomUUID();
    try {
      await this.db.withTenant(
        tenantId,
        async (manager) => {
          await manager.insert(Role, {
            id,
            tenantId,
            name: input.name,
            permissions: input.permissions,
            systemKey: null,
          });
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
    const role = await this.load(tenantId, roleId);
    if (role.systemKey === OWNER_SYSTEM_KEY) {
      throw new DomainError('OWNER_ROLE_LOCKED', 'The owner role cannot be changed', 422);
    }
    try {
      await this.db.withTenant(
        tenantId,
        async (manager) => {
          await manager.update(Role, { id: roleId, tenantId }, input);
          await this.audit.record(manager, {
            tenantId,
            actorUserId: actorId,
            entity: 'role',
            entityId: roleId,
            action: 'update',
            diff: { before: { name: role.name, permissions: role.permissions }, after: { ...input } },
          });
        },
        actorId,
      );
    } catch (error) {
      if (isPgError(error, PG_UNIQUE_VIOLATION)) {
        throw new DomainError('ROLE_NAME_TAKEN', 'A role with this name already exists', 409);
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
      // memberships reference roles with ON DELETE RESTRICT
      if (isPgError(error, PG_FOREIGN_KEY_VIOLATION)) {
        throw new DomainError('ROLE_IN_USE', 'Reassign the people with this role before deleting it', 409);
      }
      throw error;
    }
  }

  private async get(tenantId: string, roleId: string): Promise<RoleView> {
    return toRoleView(await this.load(tenantId, roleId));
  }

  private async load(tenantId: string, roleId: string): Promise<Role> {
    const role = await this.db.withTenant(tenantId, (manager) =>
      manager.findOne(Role, { where: { id: roleId, tenantId } }),
    );
    if (!role) throw new NotFoundException('Role not found');
    return role;
  }
}
