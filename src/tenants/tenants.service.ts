import { Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DatabaseContext } from '../database/database-context.js';
import { DomainError } from '../common/errors/domain.error.js';
import { AuditService } from '../audit/audit.service.js';
import { isPgError, PG_UNIQUE_VIOLATION } from '../database/pg-errors.js';
import { Membership } from '../staff/membership.entity.js';
import { Role } from '../roles/role.entity.js';
import { OWNER_SYSTEM_KEY, SEEDED_ROLES } from '../roles/permissions.js';
import { User } from '../identity/user.entity.js';
import { Tenant, type TenantStatus } from './tenant.entity.js';
import { TenantSettings } from './tenant-settings.entity.js';
import { assertPaymentServicesStillPayable } from './payment-details.js';
import type { CreateTenant, UpdateSettings, UpdateTenant } from './tenants.schemas.js';

export interface TenantView {
  id: string;
  slug: string;
  name: string;
  timezone: string;
  locale: string;
  currency: string;
  status: string;
}

export interface SettingsView {
  minLeadMinutes: number;
  maxAdvanceDays: number;
  cancelFreeUntilHours: number;
  rescheduleFreeUntilHours: number;
  maxActiveBookingsPerCustomer: number;
  autoConfirm: boolean;
  holdMinutes: number;
  slotGranularityMinutes: number;
  requireCustomerPhone: boolean;
  paymentHolder: string | null;
  paymentAccount: string | null;
  paymentAlias: string | null;
  whatsappPhone: string | null;
}

function toTenantView(tenant: Tenant, status: TenantStatus = tenant.status): TenantView {
  return {
    id: tenant.id,
    slug: tenant.slug,
    name: tenant.name,
    timezone: tenant.timezone,
    locale: tenant.locale,
    currency: tenant.currency,
    status,
  };
}

function toSettingsView(settings: TenantSettings): SettingsView {
  return {
    minLeadMinutes: settings.minLeadMinutes,
    maxAdvanceDays: settings.maxAdvanceDays,
    cancelFreeUntilHours: settings.cancelFreeUntilHours,
    rescheduleFreeUntilHours: settings.rescheduleFreeUntilHours,
    maxActiveBookingsPerCustomer: settings.maxActiveBookingsPerCustomer,
    autoConfirm: settings.autoConfirm,
    holdMinutes: settings.holdMinutes,
    slotGranularityMinutes: settings.slotGranularityMinutes,
    requireCustomerPhone: settings.requireCustomerPhone,
    paymentHolder: settings.paymentHolder,
    paymentAccount: settings.paymentAccount,
    paymentAlias: settings.paymentAlias,
    whatsappPhone: settings.whatsappPhone,
  };
}

@Injectable()
export class TenantsService {
  constructor(
    private readonly db: DatabaseContext,
    private readonly audit: AuditService,
  ) {}

  /**
   * Crea un negocio y hace de `creator` su propietario, en una sola transacción:
   * el inquilino, la configuración por defecto, los roles precargados y la membresía del propietario.
   */
  async create(creator: User, input: CreateTenant): Promise<TenantView> {
    const tenantId = randomUUID();

    try {
      const tenant = await this.db.withTenant(
        tenantId,
        async (manager) => {
          const tenant = manager.create(Tenant, {
            id: tenantId,
            slug: input.slug,
            name: input.name,
            timezone: input.timezone,
            locale: input.locale,
            currency: input.currency,
            status: 'active',
          });
          await manager.insert(Tenant, tenant);
          await manager.query(
            `INSERT INTO tenant_settings (tenant_id) VALUES ($1)`,
            [tenantId],
          );

          const roleIds = new Map<string, string>();
          for (const seeded of SEEDED_ROLES) {
            const roleId = randomUUID();
            roleIds.set(seeded.systemKey, roleId);
            await manager.insert(Role, {
              id: roleId,
              tenantId,
              name: seeded.name,
              permissions: [...seeded.permissions],
              systemKey: seeded.systemKey,
            });
          }

          await manager.insert(Membership, {
            id: randomUUID(),
            tenantId,
            userId: creator.id,
            roleId: roleIds.get(OWNER_SYSTEM_KEY)!,
            jobTitle: null,
            status: 'active',
          });
          return tenant;
        },
        creator.id,
      );
      return toTenantView(tenant);
    } catch (error) {
      if (isPgError(error, PG_UNIQUE_VIOLATION)) {
        throw new DomainError('SLUG_TAKEN', 'That business URL is already in use', 409);
      }
      throw error;
    }
  }

  async get(tenantId: string): Promise<TenantView> {
    const tenant = await this.db.withTenant(tenantId, (manager) =>
      manager.findOne(Tenant, { where: { id: tenantId } }),
    );
    if (!tenant) throw new NotFoundException('Tenant not found');
    return toTenantView(tenant);
  }

  async update(tenantId: string, actorId: string, input: UpdateTenant): Promise<TenantView> {
    return this.db.withTenant(
      tenantId,
      async (manager) => {
        const result = await manager.update(Tenant, { id: tenantId }, input);
        if (result.affected !== 1) throw new NotFoundException('Tenant not found');
        await this.audit.record(manager, {
          tenantId,
          actorUserId: actorId,
          entity: 'tenant',
          entityId: tenantId,
          action: 'update',
          diff: { ...input },
        });
        const tenant = await manager.findOneByOrFail(Tenant, { id: tenantId });
        return toTenantView(tenant);
      },
      actorId,
    );
  }

  /** Cierra temporalmente el negocio: sus páginas públicas y el acceso de su personal se detienen hasta que se reactive. */
  suspend(tenantId: string, actorId: string, reason: string | undefined): Promise<TenantView> {
    return this.changeStatus(tenantId, actorId, ['active'], 'suspended', 'suspend', { reason: reason ?? null });
  }

  reactivate(tenantId: string, actorId: string): Promise<TenantView> {
    return this.changeStatus(tenantId, actorId, ['suspended'], 'active', 'reactivate', {});
  }

  /**
   * Baja lógica: el negocio y su historial quedan en la base de datos, pero
   * nada vuelve a responder por él. Su URL queda reservada para que nadie pueda apropiársela.
   */
  async remove(tenantId: string, actorId: string, confirmSlug: string): Promise<TenantView> {
    return this.db.withTenant(
      tenantId,
      async (manager) => {
        const tenant = await manager.findOne(Tenant, { where: { id: tenantId } });
        if (!tenant || tenant.status === 'deleted') throw new NotFoundException('Tenant not found');
        if (confirmSlug !== tenant.slug) {
          throw new DomainError('SLUG_CONFIRMATION_MISMATCH', 'Type the business URL exactly to confirm', 422);
        }
        const deletedAt = new Date();
        await manager.update(Tenant, { id: tenantId }, { status: 'deleted', deletedAt });
        await this.audit.record(manager, {
          tenantId,
          actorUserId: actorId,
          entity: 'tenant',
          entityId: tenantId,
          action: 'update',
          diff: { status: { from: tenant.status, to: 'deleted' } },
        });
        return toTenantView(tenant, 'deleted');
      },
      actorId,
    );
  }

  private async changeStatus(
    tenantId: string,
    actorId: string,
    from: TenantStatus[],
    to: TenantStatus,
    action: string,
    extra: Record<string, unknown>,
  ): Promise<TenantView> {
    return this.db.withTenant(
      tenantId,
      async (manager) => {
        const tenant = await manager.findOne(Tenant, { where: { id: tenantId } });
        if (!tenant || tenant.status === 'deleted') throw new NotFoundException('Tenant not found');
        if (!from.includes(tenant.status)) {
          throw new DomainError(
            'INVALID_TENANT_STATE',
            `A ${tenant.status} business cannot be ${action === 'suspend' ? 'suspended' : 'reactivated'}`,
            422,
          );
        }
        await manager.update(Tenant, { id: tenantId }, { status: to });
        await this.audit.record(manager, {
          tenantId,
          actorUserId: actorId,
          entity: 'tenant',
          entityId: tenantId,
          action: 'update',
          diff: { status: { from: tenant.status, to }, action, ...extra },
        });
        return toTenantView(tenant, to);
      },
      actorId,
    );
  }

  async getSettings(tenantId: string): Promise<SettingsView> {
    const settings = await this.db.withTenant(tenantId, (manager) =>
      manager.findOne(TenantSettings, { where: { tenantId } }),
    );
    if (!settings) throw new NotFoundException('Tenant settings not found');
    return toSettingsView(settings);
  }

  async updateSettings(
    tenantId: string,
    actorId: string,
    input: UpdateSettings,
  ): Promise<SettingsView> {
    return this.db.withTenant(
      tenantId,
      async (manager) => {
        const result = await manager.update(TenantSettings, { tenantId }, input);
        if (result.affected !== 1) throw new NotFoundException('Tenant settings not found');
        await this.audit.record(manager, {
          tenantId,
          actorUserId: actorId,
          entity: 'tenant_settings',
          entityId: tenantId,
          action: 'update',
          diff: { ...input },
        });
        await assertPaymentServicesStillPayable(manager, tenantId);
        const settings = await manager.findOneByOrFail(TenantSettings, { tenantId });
        return toSettingsView(settings);
      },
      actorId,
    );
  }
}
