import { Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DatabaseContext } from '../database/database-context.js';
import { AuditService } from '../audit/audit.service.js';
import { Location } from './location.entity.js';
import type { CreateLocation, UpdateLocation } from './locations.schemas.js';

export interface LocationView {
  id: string;
  name: string;
  timezone: string;
  active: boolean;
}

function toView(location: Location): LocationView {
  return { id: location.id, name: location.name, timezone: location.timezone, active: location.active };
}

@Injectable()
export class LocationsService {
  constructor(
    private readonly db: DatabaseContext,
    private readonly audit: AuditService,
  ) {}

  list(tenantId: string, onlyActive = false): Promise<LocationView[]> {
    return this.db.withTenant(tenantId, async (manager) => {
      const rows = await manager.find(Location, {
        where: onlyActive ? { tenantId, active: true } : { tenantId },
        order: { name: 'ASC' },
      });
      return rows.map(toView);
    });
  }

  async create(tenantId: string, actorId: string, input: CreateLocation): Promise<LocationView> {
    const id = randomUUID();
    await this.db.withTenant(
      tenantId,
      async (manager) => {
        await manager.insert(Location, { id, tenantId, name: input.name, timezone: input.timezone, active: true });
        await this.audit.record(manager, {
          tenantId,
          actorUserId: actorId,
          entity: 'location',
          entityId: id,
          action: 'create',
          diff: { ...input },
        });
      },
      actorId,
    );
    return this.get(tenantId, id);
  }

  async update(tenantId: string, actorId: string, locationId: string, input: UpdateLocation): Promise<LocationView> {
    await this.db.withTenant(
      tenantId,
      async (manager) => {
        const result = await manager.update(Location, { id: locationId, tenantId }, input);
        if (result.affected !== 1) throw new NotFoundException('Location not found');
        await this.audit.record(manager, {
          tenantId,
          actorUserId: actorId,
          entity: 'location',
          entityId: locationId,
          action: 'update',
          diff: { ...input },
        });
      },
      actorId,
    );
    return this.get(tenantId, locationId);
  }

  private async get(tenantId: string, locationId: string): Promise<LocationView> {
    const location = await this.db.withTenant(tenantId, (manager) =>
      manager.findOne(Location, { where: { id: locationId, tenantId } }),
    );
    if (!location) throw new NotFoundException('Location not found');
    return toView(location);
  }
}
