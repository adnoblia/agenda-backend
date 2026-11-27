import type { EntityManager } from 'typeorm';
import { Location } from './location.entity.js';

/**
 * The time zone a resource's schedule is read in: its own override, else its
 * location's zone, else the business's zone. One rule, used everywhere.
 */
export async function zoneOf(
  manager: EntityManager,
  resource: { tenantId: string; timezone: string | null; locationId: string | null },
  businessZone: string,
): Promise<string> {
  if (resource.timezone) return resource.timezone;
  if (resource.locationId) {
    const location = await manager.findOne(Location, {
      where: { id: resource.locationId, tenantId: resource.tenantId },
      select: { timezone: true },
    });
    if (location) return location.timezone;
  }
  return businessZone;
}
