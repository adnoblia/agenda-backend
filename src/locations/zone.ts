import type { EntityManager } from 'typeorm';
import { Location } from './location.entity.js';

/**
 * La zona horaria en la que se lee el horario de un recurso: la propia si la tiene, si no
 * la de su sede, y si no la del negocio. Una sola regla, usada en todas partes.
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
