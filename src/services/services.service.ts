import { Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DatabaseContext } from '../database/database-context.js';
import { AuditService } from '../audit/audit.service.js';
import { BookableService } from './bookable-service.entity.js';
import type { CreateService, UpdateService } from './services.schemas.js';
import { assertPaymentReady } from '../tenants/payment-details.js';

export interface ServiceView {
  id: string;
  name: string;
  category: string | null;
  durationMinutes: number;
  priceCents: number;
  currency: string;
  bufferBeforeMinutes: number;
  bufferAfterMinutes: number;
  active: boolean;
  requiresPayment: boolean;
}

function toView(service: BookableService): ServiceView {
  return {
    id: service.id,
    name: service.name,
    category: service.category,
    durationMinutes: service.durationMinutes,
    priceCents: service.priceCents,
    currency: service.currency,
    bufferBeforeMinutes: service.bufferBeforeMinutes,
    bufferAfterMinutes: service.bufferAfterMinutes,
    active: service.active,
    requiresPayment: service.requiresPayment,
  };
}

@Injectable()
export class ServicesService {
  constructor(
    private readonly db: DatabaseContext,
    private readonly audit: AuditService,
  ) {}

  list(tenantId: string): Promise<ServiceView[]> {
    return this.db.withTenant(tenantId, async (manager) => {
      const services = await manager.find(BookableService, {
        where: { tenantId },
        order: { name: 'ASC' },
      });
      return services.map(toView);
    });
  }

  async create(tenantId: string, actorId: string, input: CreateService): Promise<ServiceView> {
    const id = randomUUID();
    await this.db.withTenant(
      tenantId,
      async (manager) => {
        if (input.requiresPayment) await assertPaymentReady(manager, tenantId);
        await manager.insert(BookableService, { id, tenantId, ...input });
        await this.audit.record(manager, {
          tenantId,
          actorUserId: actorId,
          entity: 'service',
          entityId: id,
          action: 'create',
          diff: { ...input },
        });
      },
      actorId,
    );
    return this.get(tenantId, id);
  }

  async update(
    tenantId: string,
    actorId: string,
    serviceId: string,
    input: UpdateService,
  ): Promise<ServiceView> {
    await this.db.withTenant(
      tenantId,
      async (manager) => {
        if (input.requiresPayment) await assertPaymentReady(manager, tenantId);
        const result = await manager.update(BookableService, { id: serviceId, tenantId }, input);
        if (result.affected !== 1) throw new NotFoundException('Service not found');
        await this.audit.record(manager, {
          tenantId,
          actorUserId: actorId,
          entity: 'service',
          entityId: serviceId,
          action: 'update',
          diff: { ...input },
        });
      },
      actorId,
    );
    return this.get(tenantId, serviceId);
  }

  private async get(tenantId: string, serviceId: string): Promise<ServiceView> {
    const service = await this.db.withTenant(tenantId, (manager) =>
      manager.findOne(BookableService, { where: { id: serviceId, tenantId } }),
    );
    if (!service) throw new NotFoundException('Service not found');
    return toView(service);
  }
}
