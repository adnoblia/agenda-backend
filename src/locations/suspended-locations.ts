import { IsNull, Not, type EntityManager } from 'typeorm';
import { Location } from './location.entity.js';

/** Ids de las sedes suspendidas de un negocio. Su personal y sus recursos no atienden. */
export async function suspendedLocationIds(manager: EntityManager, tenantId: string): Promise<Set<string>> {
  const rows = await manager.find(Location, {
    where: { tenantId, suspendedAt: Not(IsNull()) },
    select: { id: true },
  });
  return new Set(rows.map((row) => row.id));
}
