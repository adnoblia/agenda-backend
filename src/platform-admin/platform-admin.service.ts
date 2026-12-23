import { Injectable, NotFoundException } from '@nestjs/common';
import { In } from 'typeorm';
import { DatabaseContext } from '../database/database-context.js';
import { AuditService } from '../audit/audit.service.js';
import { DomainError } from '../common/errors/domain.error.js';
import { isUuid } from '../common/validators/uuid.js';
import { Location } from '../locations/location.entity.js';
import { Membership } from '../staff/membership.entity.js';
import { Tenant } from '../tenants/tenant.entity.js';
import { TenantsService } from '../tenants/tenants.service.js';
import { User } from '../identity/user.entity.js';

export interface AdminTenantSummary {
  id: string;
  slug: string;
  name: string;
  status: string;
  timezone: string;
  locations: number;
  members: number;
}

export interface AdminTenantDetail extends AdminTenantSummary {
  sedes: { id: string; name: string; timezone: string; active: boolean; suspended: boolean }[];
  personas: { membershipId: string; userId: string; name: string; email: string; role: string; status: string }[];
}

/**
 * Lo que hace el administrador de la plataforma. Lee negocios de todos los inquilinos, así que
 * cada lectura de datos de un negocio va dentro de su propio contexto de inquilino (RLS intacta).
 */
@Injectable()
export class PlatformAdminService {
  constructor(
    private readonly db: DatabaseContext,
    private readonly audit: AuditService,
    private readonly tenants: TenantsService,
  ) {}

  async listTenants(): Promise<AdminTenantSummary[]> {
    const rows = await this.db.global((manager) => manager.find(Tenant, { order: { name: 'ASC' } }));
    const summaries: AdminTenantSummary[] = [];
    for (const tenant of rows) {
      const counts = await this.counts(tenant.id);
      summaries.push(summary(tenant, counts));
    }
    return summaries;
  }

  async tenant(tenantId: string): Promise<AdminTenantDetail> {
    const tenant = await this.requireTenant(tenantId);
    const { locations, memberships } = await this.db.withTenant(tenantId, async (manager) => ({
      locations: await manager.find(Location, { where: { tenantId }, order: { name: 'ASC' } }),
      memberships: await manager.find(Membership, {
        where: { tenantId },
        relations: { role: true },
        order: { createdAt: 'ASC' },
      }),
    }));
    const users = await this.usersById(memberships.map((m) => m.userId));

    return {
      ...summary(tenant, { locations: locations.length, members: memberships.length }),
      sedes: locations.map((l) => ({
        id: l.id,
        name: l.name,
        timezone: l.timezone,
        active: l.active,
        suspended: l.suspendedAt !== null,
      })),
      personas: memberships.map((m) => {
        const user = users.get(m.userId);
        return {
          membershipId: m.id,
          userId: m.userId,
          name: user?.name ?? '',
          email: user?.email ?? '',
          role: m.role.name,
          status: m.status,
        };
      }),
    };
  }

  suspendTenant(actorId: string, tenantId: string, reason: string | undefined) {
    return this.tenants.suspend(tenantId, actorId, reason);
  }

  reactivateTenant(actorId: string, tenantId: string) {
    return this.tenants.reactivate(tenantId, actorId);
  }

  deleteTenant(actorId: string, tenantId: string, confirmSlug: string) {
    return this.tenants.remove(tenantId, actorId, confirmSlug);
  }

  async setLocationSuspended(
    actorId: string,
    tenantId: string,
    locationId: string,
    suspended: boolean,
  ): Promise<{ id: string; suspended: boolean }> {
    await this.requireTenant(tenantId);
    await this.db.withTenant(
      tenantId,
      async (manager) => {
        const location = await manager.findOne(Location, { where: { id: locationId, tenantId } });
        if (!location) throw new NotFoundException('Location not found');
        await manager.update(Location, { id: locationId, tenantId }, { suspendedAt: suspended ? new Date() : null });
        await this.audit.record(manager, {
          tenantId,
          actorUserId: actorId,
          entity: 'location',
          entityId: locationId,
          action: 'update',
          diff: { suspended: { from: location.suspendedAt !== null, to: suspended } },
        });
      },
      actorId,
    );
    return { id: locationId, suspended };
  }

  async listUsers(): Promise<{ id: string; email: string; name: string; disabled: boolean; createdAt: Date }[]> {
    const rows = await this.db.global((manager) => manager.find(User, { order: { createdAt: 'DESC' } }));
    return rows.map((u) => ({
      id: u.id,
      email: u.email,
      name: u.name,
      disabled: u.disabledAt !== null,
      createdAt: u.createdAt,
    }));
  }

  async setUserDisabled(actorId: string, userId: string, disabled: boolean): Promise<{ id: string; disabled: boolean }> {
    if (disabled && actorId === userId) {
      throw new DomainError('CANNOT_DISABLE_SELF', 'No podés deshabilitar tu propia cuenta', 422);
    }
    if (!isUuid(userId)) throw new NotFoundException('User not found');
    const result = await this.db.global((manager) =>
      manager.update(User, { id: userId }, { disabledAt: disabled ? new Date() : null }),
    );
    if (result.affected !== 1) throw new NotFoundException('User not found');
    return { id: userId, disabled };
  }

  private async requireTenant(tenantId: string): Promise<Tenant> {
    const tenant = isUuid(tenantId)
      ? await this.db.global((manager) => manager.findOne(Tenant, { where: { id: tenantId } }))
      : null;
    if (!tenant) throw new NotFoundException('Tenant not found');
    return tenant;
  }

  private async counts(tenantId: string): Promise<{ locations: number; members: number }> {
    return this.db.withTenant(tenantId, async (manager) => ({
      locations: await manager.count(Location, { where: { tenantId } }),
      members: await manager.count(Membership, { where: { tenantId } }),
    }));
  }

  private async usersById(ids: string[]): Promise<Map<string, User>> {
    if (ids.length === 0) return new Map();
    const users = await this.db.global((manager) => manager.find(User, { where: { id: In(ids) } }));
    return new Map(users.map((u) => [u.id, u]));
  }
}

function summary(tenant: Tenant, counts: { locations: number; members: number }): AdminTenantSummary {
  return {
    id: tenant.id,
    slug: tenant.slug,
    name: tenant.name,
    status: tenant.status,
    timezone: tenant.timezone,
    locations: counts.locations,
    members: counts.members,
  };
}
