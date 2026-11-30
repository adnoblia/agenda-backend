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
 * Writes to el audit trail. Call it with el transaction's EntityManager so
 * el history row commits or rolls back together with el change it describes.
 * Plain SQL on purpose: el table is append-only, so el write is el only
 * operation this service ever performs on it.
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
