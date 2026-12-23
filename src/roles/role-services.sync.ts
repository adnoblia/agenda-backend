import { In, type EntityManager } from 'typeorm';
import { Membership } from '../staff/membership.entity.js';
import { Resource } from '../resources/resource.entity.js';
import { ResourceService } from '../resources/resource-service.entity.js';
import { RoleService } from './role-service.entity.js';

/**
 * Hace que los servicios de la agenda de una persona sean los del puesto que tiene.
 * Solo toca los recursos de tipo `staff` vinculados a esa membresía: agrega los servicios
 * que faltan (sin overrides) y quita los que el puesto ya no hace. Las filas que se
 * conservan mantienen su duración o precio propios.
 *
 * Debe llamarse dentro de la misma transacción que cambia el puesto o sus servicios.
 */
export async function syncMembership(manager: EntityManager, tenantId: string, membershipId: string): Promise<void> {
  const membership = await manager.findOne(Membership, { where: { id: membershipId, tenantId } });
  if (!membership) return;

  const agendas = await manager.find(Resource, { where: { tenantId, membershipId, type: 'staff' } });
  if (agendas.length === 0) return;

  const wanted = (await manager.find(RoleService, { where: { tenantId, roleId: membership.roleId } })).map(
    (link) => link.serviceId,
  );

  for (const agenda of agendas) {
    const current = await manager.find(ResourceService, { where: { tenantId, resourceId: agenda.id } });
    const stale = current.filter((link) => !wanted.includes(link.serviceId)).map((link) => link.serviceId);
    if (stale.length > 0) {
      await manager.delete(ResourceService, { tenantId, resourceId: agenda.id, serviceId: In(stale) });
    }
    const have = new Set(current.map((link) => link.serviceId));
    const missing = wanted.filter((serviceId) => !have.has(serviceId));
    if (missing.length > 0) {
      await manager.insert(
        ResourceService,
        missing.map((serviceId) => ({
          resourceId: agenda.id,
          serviceId,
          tenantId,
          durationOverrideMinutes: null,
          priceOverrideCents: null,
        })),
      );
    }
  }
}

/** Sincroniza a todas las personas que tienen un puesto. */
export async function syncRole(manager: EntityManager, tenantId: string, roleId: string): Promise<void> {
  const members = await manager.find(Membership, { where: { tenantId, roleId }, select: { id: true } });
  for (const member of members) {
    await syncMembership(manager, tenantId, member.id);
  }
}
