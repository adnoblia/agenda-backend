import { Injectable, NotFoundException } from '@nestjs/common';
import { DateTime } from 'luxon';
import { In } from 'typeorm';
import { DatabaseContext } from '../database/database-context.js';
import { Tenant } from '../tenants/tenant.entity.js';
import { TenantSettings } from '../tenants/tenant-settings.entity.js';
import { BookableService } from '../services/bookable-service.entity.js';
import { ResourceService } from '../resources/resource-service.entity.js';
import { Resource } from '../resources/resource.entity.js';
import { Location } from '../locations/location.entity.js';
import { findSlots } from './engine/slots.js';
import { startOfLocalDay, toLocalParts } from './engine/working-time.js';
import { loadResourceInputs } from './resource-inputs.js';
import { zoneOf } from '../locations/zone.js';
import type { AvailabilityQuery } from './availability.schemas.js';

export interface SlotView {
  resourceId: string;
  startsAt: string;
  endsAt: string;
  timezone: string;
  localDate: string;
  localTime: string;
}

export interface CatalogView {
  tenant: { name: string; slug: string; timezone: string; currency: string; locale: string };
  services: { id: string; name: string; durationMinutes: number; priceCents: number; currency: string }[];
  resources: {
    id: string;
    name: string;
    type: string;
    color: string | null;
    locationId: string | null;
    serviceIds: string[];
  }[];
}

@Injectable()
export class AvailabilityService {
  constructor(private readonly db: DatabaseContext) {}

  /**
   * Bookable slots of un service for un public business. Only active services,
   * active resources that accept bookings, and only el resources that offer
   * el service are considered.
   */
  /** Active locations of un public business, for un location picker. */
  async locations(tenantSlug: string): Promise<{ id: string; name: string; timezone: string }[]> {
    const tenant = await this.db.global((manager) =>
      manager.findOne(Tenant, { where: { slug: tenantSlug, status: 'active' }, select: { id: true } }),
    );
    if (!tenant) throw new NotFoundException('Business not found');
    return this.db.withTenant(tenant.id, async (manager) => {
      const rows = await manager.find(Location, { where: { tenantId: tenant.id, active: true }, order: { name: 'ASC' } });
      return rows.map((l) => ({ id: l.id, name: l.name, timezone: l.timezone }));
    });
  }

  /**
   * What un public business sells: its active services and el resources that
   * accept bookings, with el services each uno offers. Lets un booking page
   * render el whole menu without knowing any id in advance.
   */
  async catalog(tenantSlug: string): Promise<CatalogView> {
    const tenant = await this.db.global((manager) =>
      manager.findOne(Tenant, { where: { slug: tenantSlug, status: 'active' } }),
    );
    if (!tenant) throw new NotFoundException('Business not found');

    return this.db.withTenant(tenant.id, async (manager) => {
      const services = await manager.find(BookableService, {
        where: { tenantId: tenant.id, active: true },
        order: { name: 'ASC' },
      });
      const resources = await manager.find(Resource, {
        where: { tenantId: tenant.id, active: true, acceptsBookings: true },
        order: { name: 'ASC' },
      });
      const links = await manager.find(ResourceService, { where: { tenantId: tenant.id } });
      const activeServiceIds = new Set(services.map((s) => s.id));

      return {
        tenant: {
          name: tenant.name,
          slug: tenant.slug,
          timezone: tenant.timezone,
          currency: tenant.currency,
          locale: tenant.locale,
        },
        services: services.map((s) => ({
          id: s.id,
          name: s.name,
          durationMinutes: s.durationMinutes,
          priceCents: s.priceCents,
          currency: s.currency,
        })),
        resources: resources.map((r) => ({
          id: r.id,
          name: r.name,
          type: r.type,
          color: r.color,
          locationId: r.locationId,
          serviceIds: links
            .filter((l) => l.resourceId === r.id && activeServiceIds.has(l.serviceId))
            .map((l) => l.serviceId),
        })),
      };
    });
  }

  async search(tenantSlug: string, query: AvailabilityQuery): Promise<{ slots: SlotView[] }> {
    const tenant = await this.db.global((manager) =>
      manager.findOne(Tenant, { where: { slug: tenantSlug, status: 'active' } }),
    );
    if (!tenant) throw new NotFoundException('Business not found');

    return this.db.withTenant(tenant.id, async (manager) => {
      const settings = await manager.findOneByOrFail(TenantSettings, { tenantId: tenant.id });
      const service = await manager.findOne(BookableService, {
        where: { id: query.serviceId, tenantId: tenant.id, active: true },
      });
      if (!service) throw new NotFoundException('Service not found');

      // Only resources that offer this service; optionally narrowed to uno of them.
      const links = (
        await manager.find(ResourceService, { where: { serviceId: service.id, tenantId: tenant.id } })
      ).filter((l) => query.resourceId === undefined || l.resourceId === query.resourceId);
      const resources = (
        await manager.find(Resource, {
          where: {
            tenantId: tenant.id,
            active: true,
            acceptsBookings: true,
            id: In(links.map((l) => l.resourceId)),
          },
        })
      ).filter((r) => query.locationId === undefined || r.locationId === query.locationId);

      const slots: SlotView[] = [];
      for (const resource of resources) {
        const link = links.find((l) => l.resourceId === resource.id)!;
        const zone = await zoneOf(manager, resource, tenant.timezone);
        const rangeFrom = startOfLocalDay(query.from, zone);
        const rangeTo = DateTime.fromISO(query.to, { zone }).plus({ days: 1 }).startOf('day').toMillis();
        const now = Date.now();

        const inputs = await loadResourceInputs(manager, {
          tenantId: tenant.id,
          resourceId: resource.id,
          zone,
          from: rangeFrom,
          to: rangeTo,
          now,
        });

        const found = findSlots({
          zone,
          from: rangeFrom,
          to: rangeTo,
          now,
          ...inputs,
          durationMinutes: link.durationOverrideMinutes ?? service.durationMinutes,
          bufferBeforeMinutes: service.bufferBeforeMinutes,
          bufferAfterMinutes: service.bufferAfterMinutes,
          granularityMinutes: settings.slotGranularityMinutes,
          minLeadMinutes: settings.minLeadMinutes,
          maxAdvanceDays: settings.maxAdvanceDays,
        });

        for (const slot of found) {
          const local = toLocalParts(slot.start, zone);
          slots.push({
            resourceId: resource.id,
            startsAt: new Date(slot.start).toISOString(),
            endsAt: new Date(slot.end).toISOString(),
            timezone: zone,
            localDate: local.date,
            localTime: local.time,
          });
        }
      }
      return { slots: slots.sort((a, b) => a.startsAt.localeCompare(b.startsAt)) };
    });
  }
}

