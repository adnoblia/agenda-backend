import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import type { AuditAction } from './audit-entry.entity.js';

export interface AuditRecord {
  tenantId: string;
  actorUserId: string | null;
  entity: string;
  entityId: string;
  action: AuditAction;
  diff?: Record<string, unknown>;
}

/**
 * Escribe en la auditoría. Llámalo con el EntityManager de la transacción para que
 * la fila del historial se confirme o se revierta junto con el cambio que describe.
 * SQL plano a propósito: la tabla solo admite inserciones, así que escribir es la
 * única operación que este servicio realiza sobre ella.
 */
@Injectable()
export class AuditService {
  async record(manager: EntityManager, entry: AuditRecord): Promise<void> {
    await manager.query(
      `INSERT INTO audit_log (tenant_id, actor_user_id, entity, entity_id, action, diff)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
      [
        entry.tenantId,
        entry.actorUserId,
        entry.entity,
        entry.entityId,
        entry.action,
        JSON.stringify(entry.diff ?? {}),
      ],
    );
  }
}
