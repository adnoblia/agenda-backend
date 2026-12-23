import { Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { In, type EntityManager } from 'typeorm';
import { DatabaseContext } from '../database/database-context.js';
import { isPgError, PG_UNIQUE_VIOLATION } from '../database/pg-errors.js';
import { DomainError } from '../common/errors/domain.error.js';
import { AuditService } from '../audit/audit.service.js';
import { Membership } from '../staff/membership.entity.js';
import { Location } from '../locations/location.entity.js';
import { BookableService } from '../services/bookable-service.entity.js';
import { Resource, type ResourceType } from './resource.entity.js';
import { ResourceService } from './resource-service.entity.js';
import type { CreateResource, SetResourceServices, UpdateResource } from './resources.schemas.js';
import { syncMembership } from '../roles/role-services.sync.js';

export interface ResourceServiceLink {
  serviceId: string;
  durationOverrideMinutes: number | null;
  priceOverrideCents: number | null;
}

export interface ResourceView {
  id: string;
  type: ResourceType;
  name: string;
  membershipId: string | null;
  acceptsBookings: boolean;
  active: boolean;
  timezone: string | null;
  locationId: string | null;
  color: string | null;
  services: ResourceServiceLink[];
}

@Injectable()
export class ResourcesService {
  constructor(
    private readonly db: DatabaseContext,
    private readonly audit: AuditService,
  ) {}

  async list(tenantId: string): Promise<ResourceView[]> {
    return this.db.withTenant(tenantId, async (manager) => {
      const resources = await manager.find(Resource, {
        where: { tenantId },
        order: { name: 'ASC' },
      });
      const links = resources.length
        ? await manager.find(ResourceService, {
            where: { resourceId: In(resources.map((r) => r.id)) },
          })
        : [];
      return resources.map((resource) => toView(resource, links));
    });
  }

  async create(tenantId: string, actorId: string, input: CreateResource): Promise<ResourceView> {
    const id = randomUUID();
    try {
      await this.db.withTenant(tenantId, async (manager) => {
        if (input.locationId !== undefined) await this.assertLocation(manager, tenantId, input.locationId);
        if (input.membershipId !== undefined) {
          const membership = await manager.findOne(Membership, {
            where: { id: input.membershipId, tenantId },
          });
          if (!membership) {
            throw new DomainError('MEMBERSHIP_NOT_FOUND', 'That person does not belong to this business', 422);
          }
        }
        await manager.insert(Resource, {
          id,
          tenantId,
          type: input.type,
          name: input.name,
          membershipId: input.membershipId ?? null,
          locationId: input.locationId ?? null,
          acceptsBookings: input.acceptsBookings,
          active: true,
          timezone: input.timezone ?? null,
          color: input.color ?? null,
        });
        if (input.type === 'staff' && input.membershipId) {
          await syncMembership(manager, tenantId, input.membershipId);
        }
        await this.audit.record(manager, {
          tenantId,
          actorUserId: actorId,
          entity: 'resource',
          entityId: id,
          action: 'create',
          diff: { ...input },
        });
      }, actorId);
    } catch (error) {
      if (isPgError(error, PG_UNIQUE_VIOLATION)) {
        throw new DomainError('RESOURCE_EXISTS', 'That person already has an agenda', 409);
      }
      throw error;
    }
    return this.get(tenantId, id);
  }

  async update(
    tenantId: string,
    actorId: string,
    resourceId: string,
    input: UpdateResource,
  ): Promise<ResourceView> {
    await this.db.withTenant(
      tenantId,
      async (manager) => {
        if (input.locationId) await this.assertLocation(manager, tenantId, input.locationId);
        const result = await manager.update(Resource, { id: resourceId, tenantId }, input);
        if (result.affected !== 1) throw new NotFoundException('Resource not found');
        await this.audit.record(manager, {
          tenantId,
          actorUserId: actorId,
          entity: 'resource',
          entityId: resourceId,
          action: 'update',
          diff: { ...input },
        });
      },
      actorId,
    );
    return this.get(tenantId, resourceId);
  }

  /** Reemplaza la lista completa de servicios que ofrece este recurso. */
  async setServices(
    tenantId: string,
    actorId: string,
    resourceId: string,
    input: SetResourceServices,
  ): Promise<ResourceView> {
    await this.db.withTenant(
      tenantId,
      async (manager) => {
        await this.requireResource(manager, tenantId, resourceId);

        const ids = input.services.map((s) => s.serviceId);
        if (ids.length > 0) {
          const found = await manager.find(BookableService, {
            where: { id: In(ids), tenantId },
            select: { id: true },
          });
          if (found.length !== ids.length) {
            throw new DomainError('SERVICE_NOT_FOUND', 'One of the services does not exist in this business', 422);
          }
        }

        await manager.delete(ResourceService, { resourceId, tenantId });
        if (ids.length > 0) {
          await manager.insert(
            ResourceService,
            input.services.map((s) => ({
              resourceId,
              tenantId,
              serviceId: s.serviceId,
              durationOverrideMinutes: s.durationOverrideMinutes ?? null,
              priceOverrideCents: s.priceOverrideCents ?? null,
            })),
          );
        }
        await this.audit.record(manager, {
          tenantId,
          actorUserId: actorId,
          entity: 'resource_services',
          entityId: resourceId,
          action: 'update',
          diff: { services: input.services },
        });
      },
      actorId,
    );
    return this.get(tenantId, resourceId);
  }

  private async get(tenantId: string, resourceId: string): Promise<ResourceView> {
    const view = (await this.list(tenantId)).find((r) => r.id === resourceId);
    if (!view) throw new NotFoundException('Resource not found');
    return view;
  }

  /** Una sede debe pertenecer a este negocio y estar activa. */
  private async assertLocation(manager: EntityManager, tenantId: string, locationId: string): Promise<void> {
    const location = await manager.findOne(Location, { where: { id: locationId, tenantId, active: true } });
    if (!location) throw new DomainError('LOCATION_NOT_FOUND', 'That location does not exist or is inactive', 422);
  }

  private async requireResource(
    manager: EntityManager,
    tenantId: string,
    resourceId: string,
  ): Promise<Resource> {
    const resource = await manager.findOne(Resource, { where: { id: resourceId, tenantId } });
    if (!resource) throw new NotFoundException('Resource not found');
    return resource;
  }
}

function toView(resource: Resource, links: ResourceService[]): ResourceView {
  return {
    id: resource.id,
    type: resource.type,
    name: resource.name,
    membershipId: resource.membershipId,
    acceptsBookings: resource.acceptsBookings,
    active: resource.active,
    timezone: resource.timezone,
    locationId: resource.locationId,
    color: resource.color,
    services: links
      .filter((link) => link.resourceId === resource.id)
      .map((link) => ({
        serviceId: link.serviceId,
        durationOverrideMinutes: link.durationOverrideMinutes,
        priceOverrideCents: link.priceOverrideCents,
      })),
  };
}
